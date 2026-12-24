// (E11) Pagar o rechazar pendientes: lo que la pantalla recuerda y los textos del resultado. Puro: dice solo lo que la base
// confirmó y nunca le echa la culpa a otro aparato sin poder probarlo (r2).
import type { ResultadoPendiente } from '../../shared/api/cash'

export type Accion = 'pagar' | 'rechazar'
type NoHecho = Exclude<ResultadoPendiente, { estado: 'hecho' }>
/** `propio`: ya lo había resuelto ESTA pantalla (la base se lo confirmó) y la lista estaba vieja. Lo único que se puede probar. */
export interface Problema<F> { row: F; res: NoHecho; propio?: boolean }

export interface FilaPendiente {
  id: string
  fecha: string
  turno: string
  crc: number       // amount_crc ORIGINAL (para tachar si hay crédito aplicado)
  usd: number
  ref: string
  aplicado: number  // crédito aplicado (no reversado) a esta factura (mig 053)
  residual: number  // crc − aplicado = lo que falta pagar
}
/** El grupo, con lo que hace falta después de que salga de la lista. */
export interface Destino { key: string; name: string; titulo: string; esPropinas: boolean; whatsapp: string | null }
/** `hechos` = solo lo que la base confirmó. `visto` = cuándo se supo de los problemas (ver ESPERA_SELLO). */
export interface Resultado {
  accion: Accion; g: Destino; hechos: FilaPendiente[]; problemas: Problema<FilaPendiente>[]; visto: number; correoFallo?: boolean
}
/** `vez` cambia cada vez que se pregunta algo distinto: la confirmación arranca de nuevo, con el foco en «Cancelar». */
export interface PorPagar { g: Destino; rows: FilaPendiente[]; vez: number; aviso?: 'cambio' | 'sin_leer' }
/** Vive en CashModule: así, si la persona cambia de pestaña mientras se paga, al volver ve la espera o el resultado. */
export interface PagoEnPantalla { porPagar: PorPagar | null; trabajando: Accion | 'enviar' | null; resultado: Resultado | null }
export const SIN_PAGO: PagoEnPantalla = { porPagar: null, trabajando: null, resultado: null }

/** ms. Lo que tarda «Sí» en habilitarse al aparecer: el segundo toque de un doble toque no contesta la pregunta (R54).
 *  Las pruebas que tocan sin pausa lo ponen en 0. */
export const ASENTAR = { ms: 400 }
/** ms. El correo de un pago sale solo y sella la fila unos segundos después (en prod, menos de 10). Antes de mandar uno a
 *  mano se espera esto desde que se vio el problema: si el automático venía en camino, el sello ya está y no salen dos. */
export const ESPERA_SELLO = { ms: 15000 }

export const seReintenta = ({ res }: Problema<unknown>): boolean =>
  res.estado === 'sin_confirmar' || (res.estado === 'fallo' && !res.sinReintento)

/** Un intento suma sobre lo ya hecho en el mismo pago, para que el comprobante lleve todas las facturas. */
export function sumarResultado(
  prev: Resultado | null, accion: Accion, g: Destino, hechos: FilaPendiente[], problemas: Problema<FilaPendiente>[],
): Resultado | null {
  const sigue = prev && prev.accion === accion && prev.g.key === g.key ? prev : null
  const ids = new Set([...hechos, ...problemas.map(p => p.row)].map(r => r.id))
  const total: Resultado = {
    accion, g, visto: Date.now(), hechos: [...(sigue?.hechos ?? []), ...hechos],
    problemas: [...(sigue?.problemas ?? []).filter(p => !ids.has(p.row.id)), ...problemas],
  }
  const hayComprobante = accion === 'pagar' && !g.esPropinas && total.hechos.length > 0
  return sigue || total.problemas.length || hayComprobante ? total : null
}

/** Le da tiempo a sellar al correo automático que pudiera venir en camino. */
export const esperarSello = ({ visto }: Resultado) => new Promise<void>(ok => { setTimeout(ok, visto + ESPERA_SELLO.ms - Date.now()) })

/** Después de «Enviar comprobante»: `avisados` = los que ya salieron. Si alguno no, se vuelve a esperar antes del próximo intento. */
export const trasEnviar = (r: Resultado, pedidos: string[], avisados: string[]): Resultado => ({
  ...r, visto: Date.now(), correoFallo: pedidos.some(id => !avisados.includes(id)),
  problemas: r.problemas.map(p => p.res.estado === 'ya_resuelto' && avisados.includes(p.row.id) ? { ...p, res: { ...p.res, avisado: true } } : p),
})

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`
const HECHO = { pagar: 'pagado', rechazar: 'rechazado' } as const
const QUEDO = { aprobado: 'pagado', rechazado: 'rechazado' } as const

/** «4 pagados · 1 falló», «1 pagado · 1 ya figura pagado», «0 pagados · 1 sin confirmar». */
export function tituloResultado(accion: Accion, hechos: number, problemas: Problema<unknown>[]): string {
  const partes = [plural(hechos, HECHO[accion], `${HECHO[accion]}s`)]
  const de = (f: (r: NoHecho) => boolean) => problemas.filter(p => f(p.res)).length
  const suma = (n: number, uno: string, varios: string) => { if (n) partes.push(plural(n, uno, varios)) }
  suma(de(r => r.estado === 'fallo'), 'falló', 'fallaron')
  suma(de(r => r.estado === 'ya_resuelto' && r.quedo === 'aprobado'), 'ya figura pagado', 'ya figuran pagados')
  suma(de(r => r.estado === 'ya_resuelto' && r.quedo === 'rechazado'), 'ya figura rechazado', 'ya figuran rechazados')
  suma(de(r => r.estado === 'ya_resuelto' && r.quedo === 'borrado'), 'ya no está', 'ya no están')
  suma(de(r => r.estado === 'sin_confirmar'), 'sin confirmar', 'sin confirmar')
  return partes.join(' · ')
}

/** `avisaPorCorreo`: el proveedor recibe comprobante por correo → decir si ya salió. */
export function textoProblema(accion: Accion, { res, propio }: Problema<unknown>, avisaPorCorreo: boolean): string {
  switch (res.estado) {
    case 'ya_resuelto': {
      if (res.quedo === 'borrado') return 'Ya no está en la lista de pagos: lo borraron o lo cambiaron. Acá no se cambió nada.'
      const que = propio ? `Ya lo habías ${QUEDO[res.quedo]} desde acá.`
        : `Ya figura ${QUEDO[res.quedo]}: pudo ser este mismo aparato, si se cortó la señal, u otro.`
      if (res.quedo === 'rechazado') return `${que} No se pagó.`
      const correo = !avisaPorCorreo ? '' : res.avisado ? ' El comprobante ya se envió.' : ' El comprobante no figura enviado.'
      return `${que} ${accion === 'pagar' ? 'No hay que pagarlo de nuevo' : 'No se rechazó'}.${correo}`
    }
    case 'sin_confirmar':
      return `Se cortó la señal y no sabemos si entró. Con «Reintentar» no se ${accion === 'pagar' ? 'paga' : 'rechaza'} dos veces.`
    case 'fallo':
      return res.motivo
  }
}
