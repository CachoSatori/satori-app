// Base simulada de `cash_movements` para probar DOS aparatos a la vez con la api REAL (cash.ts). Respeta los filtros del
// UPDATE como Postgres: si la fila ya no cumple el WHERE, cambia 0 filas y no da error. Lo mismo que CashPendientes.pagoSeguro.
export type FilaMov = Record<string, unknown> & { id: string; status: string }

export function crearBase() {
  const B = {
    db: new Map<string, FilaMov>(),
    creditos: [] as Record<string, unknown>[],
    documentos: [] as Record<string, unknown>[],   // facturas enlazadas
    sinDocumentos: false,                    // no se pudieron leer
    aparato: new Map<string, string>(),      // qué tiene la cola de ESTE aparato por fila
    escrituras: [] as string[],
    funciones: [] as string[],               // Edge o RPC que se llamaron (correo)
    cola: [] as unknown[],
    reloj: 0,
    // 'corte' = no llega · 'eco' = entra y se pierde la respuesta · 'reenvio' = igual, y el navegador reenvía solo el mismo pedido
    // (lo que hace Chrome, R56) · 'niega' = 4xx · 'rls' = 0 filas por permiso
    red: 'ok' as 'ok' | 'corte' | 'eco' | 'reenvio' | 'niega' | 'rls',
    leer: 'ok' as 'ok' | 'nunca' | 'solo_antes',   // 'solo_antes' = la relectura de después de escribir falla
    antesDeEscribir: null as null | (() => void),
    /** Otro aparato cambia la fila: la base sube `updated_at`, como el trigger. */
    cambiar(id: string, c: Record<string, unknown>) { Object.assign(B.db.get(id)!, c, { updated_at: `v${++B.reloj}` }) },
    estado: (id: string) => B.db.get(id)?.status,
    reiniciar() {
      B.db.clear(); B.creditos = []; B.documentos = []; B.sinDocumentos = false; B.aparato.clear(); B.escrituras = []; B.funciones = []; B.cola = []
      B.red = 'ok'; B.leer = 'ok'; B.antesDeEscribir = null
    },
  }
  const sinRed = { data: null, error: { message: 'TypeError: Failed to fetch' }, status: 0 }
  const from = (tabla: string) => {
    const filtros: [string, unknown][] = []
    let ids: string[] | null = null
    const pruebas: ((x: Record<string, unknown>) => boolean)[] = []   // gte, lte, lt y like (solo prefijo)
    const cond = (f: (x: never, v: never) => boolean) => (k: string, v: unknown) => { pruebas.push(x => f(x[k] as never, v as never)); return q }
    let cambios: Record<string, unknown> | null = null
    const escribir = () => {
      const f = [...B.db.values()].find(x => filtros.every(([k, v]) => x[k] === v))
      if (!f) return { data: [], error: null, status: 200 }
      B.cambiar(f.id, cambios!)
      return { data: [{ id: f.id }], error: null, status: 200 }
    }
    const correr = async (): Promise<unknown> => {
      if (!cambios) {
        if (!navigator.onLine || B.leer === 'nunca' || (B.leer === 'solo_antes' && B.escrituras.length)) return sinRed
        if (tabla === 'documents') return B.sinDocumentos ? sinRed : { data: B.documentos.filter(d => ids?.includes(d.linked_movement_id as string)), error: null, status: 200 }
        const filas = tabla === 'credit_applications' ? B.creditos.filter(c => ids?.includes(c.applied_to_movement_id as string))
          : [...B.db.values()].filter(f => (!ids || ids.includes(f.id)) && pruebas.every(p => p(f))).map(f => ({ ...f }))
        return { data: filas, error: null, status: 200 }
      }
      B.escrituras.push(String(cambios.status))
      if (B.red === 'corte') return sinRed
      if (B.red === 'niega') return { data: null, error: { message: 'permiso denegado' }, status: 403 }
      if (B.red === 'rls') return { data: [], error: null, status: 200 }
      B.antesDeEscribir?.()
      const r = escribir()
      return B.red === 'eco' ? sinRed : B.red === 'reenvio' ? escribir() : r
    }
    const q: Record<string, unknown> = {
      update: (c: Record<string, unknown>) => { cambios = c; return q },
      select: () => q, abortSignal: () => q, order: () => q, limit: () => q,
      // or('and(a.gte.1,a.lte.2),and(b.gte.3,b.lte.4)')
      or: (t: string) => { pruebas.push(x => [...t.matchAll(/and\((\w+)\.gte\.([\d.]+),\w+\.lte\.([\d.]+)\)/g)].some(([, k, a, b]) => Number(x[k]) >= Number(a) && Number(x[k]) <= Number(b))); return q },
      gte: cond((x, v) => x >= v), lte: cond((x, v) => x <= v), lt: cond((x, v) => x < v),
      like: cond((x: string, v: string) => x.startsWith(v.replace('%', ''))),
      eq: (k: string, v: unknown) => { filtros.push([k, v]); return q },
      in: (_k: string, v: string[]) => { ids = v; return q },
      then: (ok: (v: unknown) => unknown, no: (e: unknown) => unknown) => correr().then(ok, no),
    }
    return q
  }
  const llamar = async (f: string) => { B.funciones.push(f); return { data: null, error: null } }
  return Object.assign(B, {
    supabase: { from, rpc: llamar, functions: { invoke: llamar } },
    outbox: { enqueue: async (o: unknown) => { B.cola.push(o) }, pendingOps: async () => [] },
    estadoFilaAhora: async (key: string) => B.aparato.get(key.replace('cash_movements:', '')) ?? null,
  })
}

export const ponerLinea = (online: boolean) => Object.defineProperty(window.navigator, 'onLine', { value: online, configurable: true })
