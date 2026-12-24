// Servidor de mentira para el turno de propinas: responde a lo que pide supabase-js (from/select/insert/update/delete con
// filtros) sobre tablas en memoria, con las reglas de la base que importan acá: horas > 0, una fila por persona y turno,
// y RLS que filtra el UPDATE/DELETE sin dar error. Corren DE VERDAD tips.ts, tipsTurno.ts, tipsGuardia.ts, cache.ts y
// outbox.ts. Datos ficticios.
type Fila = Record<string, unknown>
export interface Pedido { tabla: string; op: 'select' | 'insert' | 'update' | 'delete'; filtros: [string, unknown][]; cuerpo?: Fila }

export const EMPLEADOS = [
  { id: 'e1', full_name: 'Ana Sala', role: 'salonero', is_active: true },
  { id: 'e2', full_name: 'Beto Sala', role: 'salonero', is_active: true },
  { id: 'e3', full_name: 'Barra Uno', role: 'barman', is_active: true },
]
const PUNTOS = [{ role: 'salonero', points: 10, recibe_propina: true }, { role: 'barman', points: 5, recibe_propina: true }]
export const SESION = {
  id: 's1', session_date: '2026-11-16', shift_type: 'PM', status: 'open', exchange_rate: 500, created_at: '2026-11-16T20:00:00Z', closed_by: null,
  pool_efectivo_crc: 20000, pool_efectivo_usd: 0, pool_barra_crc: 0, pool_barra_electronico_crc: 0, pool_total_crc: null,
}
export const entrada = (employee_id: string, hours_worked: number, mas: Fila = {}): Fila => ({
  id: `t-${employee_id}`, session_id: 's1', employee_id, hours_worked, tip_amount_crc: 0, tip_amount_usd: 0, covered_role: null, points: null, payout_crc: null, ...mas,
})

export function crearServidor() {
  const srv = {
    tablas: {} as Record<string, Fila[]>,
    pedidos: [] as Pedido[],
    puedeEscribir: true,
    /** Devuelve un error para ese pedido (o null). */
    fallar: null as null | ((p: Pedido) => { message: string; code?: string; status?: number } | null),
    /** Corre justo antes de aplicar una escritura o lectura: para meter a «otro aparato» en el medio. */
    antes: null as null | ((p: Pedido) => void | Promise<void>),
    /** Corre con la respuesta ya armada: una respuesta que tarda en llegar trae datos de cuando se pidió. */
    enCamino: null as null | ((p: Pedido) => Promise<void> | void),
    reset() {
      srv.tablas = {
        tip_sessions: [{ ...SESION }], tip_entries: [entrada('e1', 6), entrada('e2', 6)],
        employees: EMPLEADOS.map(e => ({ ...e })), role_tip_points: PUNTOS.map(p => ({ ...p })), exchange_rates: [{ usd_to_crc: 500, rate_date: '2026-11-16' }],
      }
      srv.pedidos = []; srv.puedeEscribir = true; srv.fallar = null; srv.antes = null; srv.enCamino = null
    },
    escrituras: () => srv.pedidos.filter(p => p.op !== 'select'),
    sesion: (id = 's1') => srv.tablas.tip_sessions.find(s => s.id === id)!,
    fila: (emp: string) => srv.tablas.tip_entries.find(e => e.employee_id === emp),
  }
  srv.reset()

  function consulta(tabla: string) {
    const p: Pedido = { tabla, op: 'select', filtros: [] }
    let uno: 'maybe' | 'single' | null = null, orden: [string, boolean] | null = null, tope = Infinity
    const correr = async () => {
      srv.pedidos.push(p)
      await srv.antes?.(p)
      const err = srv.fallar?.(p)
      if (err) return { data: null, error: { message: err.message, code: err.code ?? '' }, status: err.status ?? 400 }
      const cumple = (f: Fila) => p.filtros.every(([k, v]) => (f[k] ?? null) === v)
      let out: Fila[]
      if (p.op === 'insert') {
        const n = p.cuerpo!
        if (!srv.puedeEscribir) return { data: null, error: { message: 'new row violates row-level security policy', code: '42501' }, status: 403 }
        if (tabla === 'tip_entries') {
          if (!(Number(n.hours_worked) > 0)) return { data: null, error: { message: 'new row for relation "tip_entries" violates check constraint "tip_entries_hours_worked_check"', code: '23514' }, status: 400 }
          if (srv.tablas[tabla].some(f => f.session_id === n.session_id && f.employee_id === n.employee_id)) return { data: null, error: { message: 'duplicate key value', code: '23505' }, status: 409 }
        }
        const fila = tabla === 'tip_entries' ? { ...entrada(String(n.employee_id), 0), ...n } : { id: 's2', created_at: '2026-11-17T20:00:00Z', ...n }
        srv.tablas[tabla].push(fila); out = [fila]
      } else {
        out = srv.tablas[tabla].filter(cumple)
        if (p.op !== 'select' && !srv.puedeEscribir) out = []
        if (p.op === 'update') out.forEach(f => Object.assign(f, p.cuerpo))
        if (p.op === 'delete') srv.tablas[tabla] = srv.tablas[tabla].filter(f => !out.includes(f))
      }
      out = out.map(f => ({ ...f }))
      if (orden) { const [k, asc] = orden; out.sort((a, b) => String(a[k]).localeCompare(String(b[k])) * (asc ? 1 : -1)) }
      out = out.slice(0, tope)
      await srv.enCamino?.(p)
      return { data: uno ? out[0] ?? null : out, error: null, status: 200 }
    }
    const q = {
      select: () => q,
      insert: (f: Fila) => { p.op = 'insert'; p.cuerpo = f; return q },
      update: (f: Fila) => { p.op = 'update'; p.cuerpo = f; return q },
      delete: () => { p.op = 'delete'; return q },
      eq: (k: string, x: unknown) => { p.filtros.push([k, x]); return q },
      is: (k: string, x: unknown) => { p.filtros.push([k, x]); return q },
      order: (k: string, o?: { ascending?: boolean }) => { orden = [k, o?.ascending !== false]; return q },
      limit: (n: number) => { tope = n; return q },
      abortSignal: () => q,
      maybeSingle: () => { uno = 'maybe'; return q },
      single: () => { uno = 'single'; return q },
      then: (ok: (r: unknown) => unknown, mal?: (e: unknown) => unknown) => correr().then(ok, mal),
    }
    return q
  }
  return { srv, supabase: { from: consulta } }
}

/** IndexedDB en memoria con la misma forma que src/shared/offline/idb.ts (caché, cola y rechazadas del aparato). */
export function idbEnMemoria() {
  const cache = new Map<string, unknown>(), outbox = new Map<number, Record<string, unknown>>(), rech = new Map<string, Record<string, unknown>>()
  let seq = 0
  const STORES = { cache: 'cache', outbox: 'outbox', audit: 'audit' } as const
  return {
    limpiar: () => { cache.clear(); outbox.clear(); rech.clear() }, cache, outbox, rech,
    modulo: {
      STORES, REJECTED_STORE: 'rechazadas',
      idbGet: async (s: string, k: string) => (s === 'cache' ? cache.get(k) : undefined),
      idbPut: async (s: string, val: Record<string, unknown>, k?: string) => {
        if (s === 'cache') cache.set(k!, structuredClone(val)); else if (s === 'outbox') { seq++; outbox.set(seq, { ...structuredClone(val), seq }) }
      },
      idbGetAll: async (s: string) => (s === 'outbox' ? [...outbox.values()] : []),
      idbDelete: async (s: string, k: number) => { if (s === 'outbox') outbox.delete(k) },
      idbCount: async (s: string) => (s === 'outbox' ? outbox.size : 0),
      rejPut: async (r: Record<string, unknown>) => { rech.set(String(r.client_op_id), r) },
      rejDelete: async (id: string) => { rech.delete(id) },
      rejGetAll: async () => [...rech.values()],
      rejCount: async () => rech.size,
    },
  }
}
