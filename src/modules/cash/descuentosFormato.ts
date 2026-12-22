// Formato del aviso y del reporte de descuentos del PoS (mig 284). Sin React: lo usan AvisoDescuentos y CashDescuentos.
import { colonesDesc, horaDesc, mesaDesc, jornadaDe, TIPO_BANDA, type DescuentoPos } from '../../shared/api/descuentos'

export const MSG_NO_CAMBIA_CIERRE = 'Esto no frena el cierre ni cambia sus números.'
export const MSG_CLUB_SIN_CREDITOS =
  'Queda anotado quién fue. No suma personas ni créditos: para eso, Club → Escanear (hasta 2 h después de cobrar).'
export const MSG_ASIGNAR_SOCIO = 'Queda como su visita de ese día.'
export const MSG_PRIMERA_VEZ = 'Primera vez: con esto queda activo.'

/** Lo que dice `club_socio_asignar_factura` cuando el socio ya usó su beneficio en esa comida. */
export const yaUsoSuBeneficio = (msg: string) => msg.startsWith('Ya usó su beneficio')
export const MSG_MISMA_MESA = 'Si la anotás, el manager la revisa en Excepciones. No cuenta como otra visita.'
export const NOTA_MISMA_MESA = 'Misma mesa que la visita del socio'

export function lineaDescuento(f: DescuentoPos) {
  return [horaDesc(f.hora), mesaDesc(f.area, f.mesa), f.pct == null ? null : `${Math.round(f.pct)} %`, TIPO_BANDA[f.banda],
          colonesDesc(f.descuento_crc)].filter(Boolean).join(' · ')
}

/** Primer y último día (AAAA-MM-DD) del mes de `mes` (AAAA-MM), sin pasar de la jornada de hoy. */
export function rangoMes(mes: string, hoy: string = jornadaDe()): { desde: string; hasta: string } {
  const [a, m] = mes.split('-').map(Number)
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate()
  const fin = `${mes}-${String(ultimo).padStart(2, '0')}`
  return { desde: `${mes}-01`, hasta: fin < hoy ? fin : hoy }
}

