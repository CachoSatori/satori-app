// ── Mig 242: comprobantes SIN receptor (receptor_cedula null) de un emisor que el dueño reconoce ─────────────────────
// La base (`fe_sin_receptor`) manda la lista por emisor; acá solo se lee y se valida la forma. Nunca se inventa un dato:
// un campo raro queda en su valor neutro y una fila sin cédula se descarta.

export interface DecisionSinReceptor {
  id: string
  location_id: string
  cuenta: string
  en: string | null
  rol: string | null
  nota: string | null
  /** la decisión de gasto por proveedor (217) con esa cuenta sigue vigente: si no, los comprobantes entran sin cuenta */
  gasto_vigente: boolean
}
export interface EmisorSinReceptor {
  cedula: string
  nombre: string | null
  comprobantes: number
  /** los que entran al P&L si se acepta (motivo: solo «sin cédula del receptor» y, a lo sumo, «emisor no conocido») */
  aceptables: number
  /** los que quedan afuera igual (otro motivo además) */
  otros_motivos: number
  lineas: number
  desde: string | null
  hasta: string | null
  monedas: string[]
  decision: DecisionSinReceptor | null
}
export interface SinReceptor {
  rol: string | null
  emisores: EmisorSinReceptor[]
  cuentas: { id: string; nombre: string }[]
  locales: { id: string; nombre: string }[]
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const txt = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)
const ent = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

export function parsearSinReceptor(d: unknown): SinReceptor {
  const r = obj(d)
  return {
    rol: txt(r.rol),
    emisores: arr(r.emisores).map(x => {
      const e = obj(x)
      const dd = e.decision && typeof e.decision === 'object' ? obj(e.decision) : null
      return {
        cedula: txt(e.cedula) ?? '', nombre: txt(e.nombre), comprobantes: ent(e.comprobantes), aceptables: ent(e.aceptables),
        otros_motivos: ent(e.otros_motivos), lineas: ent(e.lineas), desde: txt(e.desde), hasta: txt(e.hasta),
        monedas: arr(e.monedas).map(txt).filter((m): m is string => !!m),
        decision: dd && txt(dd.id)
          ? { id: txt(dd.id) ?? '', location_id: txt(dd.location_id) ?? '', cuenta: txt(dd.cuenta) ?? '', en: txt(dd.en), rol: txt(dd.rol),
              nota: txt(dd.nota), gasto_vigente: dd.gasto_vigente === true }
          : null,
      }
    }).filter(e => e.cedula),
    cuentas: arr(r.cuentas).map(x => ({ id: txt(obj(x).id) ?? '', nombre: txt(obj(x).nombre) ?? '' })).filter(c => c.id),
    locales: arr(r.locales).map(x => ({ id: txt(obj(x).id) ?? '', nombre: txt(obj(x).nombre) ?? '' })).filter(l => l.id),
  }
}

/** La cuenta que se propone al aceptar: «seguros» si existe (el caso real: pólizas), si no, ninguna (se elige). */
export function cuentaSugerida(cuentas: { id: string }[]): string {
  return cuentas.some(c => c.id === 'seguros') ? 'seguros' : ''
}
