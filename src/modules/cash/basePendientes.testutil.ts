// Pruebas de Pendientes que reemplazan la api de Caja: acá la base dice lo mismo que la pantalla (nadie tocó nada).
// Lo que pasa cuando NO coinciden se prueba con la api real en CashPendientes.pagoSeguro.test.tsx.
import type { CashMovement } from '../../shared/types/database'
import type { revisarPendientes } from '../../shared/api/cash'
import { ASENTAR } from './resultadoPago'

ASENTAR.ms = 0   // estas pruebas tocan «Sí» apenas aparece

const movs = new Map<string, CashMovement>()
/** Envuelve al `mov()` de la prueba para que la base lo conozca. */
export const enBase = (m: CashMovement): CashMovement => { movs.set(m.id, m); return m }
export const revisarIgual: typeof revisarPendientes = async ids => ({
  creditos: [],
  filas: new Map(ids.map(id => {
    const m = movs.get(id)!
    return [id, { estado: 'pendiente', mov: { ...m, supplier_id: m.supplier_id ?? null, updated_at: `v-${id}`, proveedor_notificado_at: null } }]
  })),
})
