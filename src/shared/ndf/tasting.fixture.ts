// Facturas FICTICIAS del tasting, desde lo crudo del PoS hasta las filas que reciben `pos_ndf_ingestar`: las usan
// `tastingNdf.test.ts` y, ya normalizadas, la batería de la base (`scripts/sql/352_lote.json`). Jornada de prueba:
// 31-dic-2027 (la regla sigue vigente y ahí no hay ventas reales, tampoco en staging).
import { conOffsetCR, normalizarLote, validarPayload, type LoteNormalizado } from './ingestNdf'
import { mapTicket, type ItemCrudo } from './mapTicket'

const item = (codigo: string, nombre: string, cantidad: number, monto: number, familia: number): ItemCrudo =>
  ({ codigo, nombre, cantidad, monto, familia, familia_nombre: null, impS: monto > 0 ? monto / 10 : 0 })
export const pax = (n: number) => item('677', 'PAX', n, 0, 19)
export const pax2 = (n: number) => item('678', 'PAX x2', n, 0, 19)
export const tasting = (n: number) => item('192', 'TASTING', n, n * 1000, 11)
export const carta = (monto = 5000) => item('Z352C', 'ROLL FICTICIO', 1, monto, 3)
export const sake = (n: number) => item('691', 'SAKE TASTING x2', n, 0, 11)
export const cava = (n: number) => item('680', 'CAVA TASTING x2', n, 0, 11)
export const panna = (n: number) => item('694', 'PANNA COTTA TASTING', n, 0, 11)

export interface FacturaFicticia { nro: string; hora: string; cierra?: string | null; tipo?: string; estado?: string; area?: string; mesa?: string; items: ItemCrudo[] }

export const CIERRE_31 = '2028-01-01 00:40:00'
const N = '2027-12-31 20:00:00'
/** Los casos del dueño (A–E) y los demás. La clave es el número de factura (con el prefijo `Z352-`). */
export const FACTURAS: readonly FacturaFicticia[] = [
  { nro: 'A', hora: N, items: [pax(2), tasting(2), sake(1), cava(1), panna(1)] },
  { nro: 'B', hora: N, items: [tasting(2), sake(2), panna(1)] },
  { nro: 'C', hora: N, items: [pax(4), tasting(2), carta()] },
  { nro: 'D', hora: N, items: [tasting(2), carta()] },
  { nro: 'E', hora: N, items: [pax(3), carta()] },
  { nro: 'IMPAR', hora: N, items: [pax(2), tasting(1)] },
  { nro: 'MAS', hora: N, items: [pax(2), tasting(4)] },
  { nro: 'P678', hora: N, items: [pax2(2), pax(1), tasting(2)] },
  { nro: 'MADRUGADA', hora: '2028-01-01 00:10:00', tipo: 'B', items: [tasting(2)] },
  { nro: 'ANULADA', hora: N, estado: 'X', items: [tasting(2)] },
  { nro: 'NEGATIVA', hora: N, items: [pax(1), tasting(-2), carta()] },
  { nro: 'LINEAS', hora: N, items: [tasting(1), tasting(1)] },
  { nro: 'SOLOCERO', hora: N, items: [sake(1)] },
  // Mesa de 4 con la cuenta dividida: el PAX en una parte y el tasting en la otra. Las otras dos no son la misma cuenta.
  { nro: 'DIV-PAX', hora: N, mesa: '7', items: [pax(4), carta()] },
  { nro: 'DIV-T', hora: '2027-12-31 20:10:00', mesa: '07', items: [tasting(2)] },
  { nro: 'DIV-TARDE', hora: '2027-12-31 22:10:00', mesa: '7', items: [tasting(2)] },
  { nro: 'DIV-AREA', hora: N, mesa: '7', area: 'TERRAZA', items: [tasting(2)] },
  { nro: 'DIA1', hora: '2028-01-01 12:00:00', cierra: '2028-01-01 16:00:00', items: [pax(1), carta()] },
]
/** Antes de la fecha: el mismo código era otra cosa. `nombre` es como viaja hoy (el agente lee el maestro actual). */
export const viejas = (nombre: string): FacturaFicticia[] => [
  { nro: 'VIEJA', hora: '2026-06-10 20:00:00', cierra: '2026-06-10 23:00:00',
    items: [item('192', nombre, 4, 4000, 11), item('680', nombre === 'TASTING' ? 'CAVA TASTING x2' : `${nombre} 680`, 2, 0, 11)] },
  { nro: 'BORDE', hora: '2026-12-31 00:30:00', cierra: '2026-12-31 00:50:00', items: [item('192', nombre, 2, 2000, 11)] },
]

export function lote(local: string, facturas: readonly FacturaFicticia[], open?: unknown[]): LoteNormalizado {
  const sobre = validarPayload({
    local, ...(open ? { open } : {}),
    tickets: facturas.map(f => ({
      ...mapTicket({
        numero_factura: `Z352-${f.nro}`, fecha_hora: f.hora, estado: f.estado ?? 'C', tipo: f.tipo ?? 'M', area: f.area ?? 'SALON',
        login_cajero: '222', usuario_registra: '971', salonero_nombre: 'FICTICIO', personas: 0,
        medios: { efectivo: f.items.reduce((s, i) => s + Number(i.monto), 0) }, items: f.items,
      }),
      fecha_registra: conOffsetCR(f.hora), numero_pedido: f.nro,
      ...(f.mesa ? { mesa_factura: f.mesa, area_factura: f.area ?? 'SALON' } : {}),
      fecha_cierra: f.cierra === null ? null : conOffsetCR(f.cierra ?? CIERRE_31),
    })),
  })
  if (!sobre.ok) throw new Error(sobre.error)
  return normalizarLote(sobre.valor, '2028-01-01T06:20:00.000Z')
}

export const ABIERTAS = [
  { clave: 'Z352-P', pax: 0, pax_pedido: null, pax_alerta: 'sin_pax', pedido_abierto_en: conOffsetCR(N), updated_at: conOffsetCR(N),
    detalle_productos: [{ nombre: 'TASTING', cantidad: 2 }, { nombre: 'SAKE TASTING x2', cantidad: 3 }] },
  { clave: 'Z352-Q', pax: 0, pax_pedido: null, pax_alerta: 'sin_pax', pedido_abierto_en: conOffsetCR(N), updated_at: conOffsetCR(N),
    detalle_productos: [{ nombre: 'SAKE TASTING x2', cantidad: 3 }] },
]

/** Lo que el Edge le pasa a `pos_ndf_ingestar` (sin cursor: no mueve el corte). */
const paraLaBase = (l: LoteNormalizado) => ({
  p_local: l.local, p_tickets: l.tickets.map(t => t.fila), p_open: l.open ?? null,
  p_lineas: l.tickets.flatMap(t => t.lineas.map(x => ({ ...x, numero_factura: t.fila.numero_factura }))),
})
export const loteParaLaBase = () => ({
  // `abiertas` va aparte: en staging un snapshot borraría (dentro del rollback) las mesas reales.
  nuevas: paraLaBase(lote('santa-teresa', FACTURAS)),
  abiertas: lote('santa-teresa', [], ABIERTAS).open,
  viejas_antes: paraLaBase(lote('santa-teresa', viejas('FICTICIO VIEJO'))),
  viejas_reenvio: paraLaBase(lote('santa-teresa', viejas('TASTING'))),
  viejas_otro: paraLaBase(lote('santa-teresa', viejas('FICTICIO MAS VIEJO'))),
  nosara: paraLaBase(lote('nosara', FACTURAS.filter(f => ['B', 'E'].includes(f.nro)))),
})
