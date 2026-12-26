// Ventas · En vivo · «Saloneros»: qué se puede ver y por qué se puede ordenar.
export type VistaSaloneros = 'ranking' | 'turno' | 'jornada'
export const VISTA_LABEL: Record<VistaSaloneros, string> = { ranking: 'Ranking del día', turno: 'Por turno', jornada: 'Jornada completa' }

export type OrdenRanking = 'promPax' | 'total' | 'pax' | 'ticket'
export const ORDEN_LABEL: Record<OrdenRanking, string> = {
  promPax: 'Prom/PAX', total: 'Ventas', pax: 'PAX', ticket: 'Ticket/ítem',
}
