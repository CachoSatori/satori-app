// Una base de Supabase simulada que FILTRA de verdad (eq, neq, in, like, rangos, orden y límite). Solo lectura, para pruebas.
export type Fila = Record<string, unknown>
export interface Base { tablas: Record<string, Fila[]>; falla: (tabla: string, pedidos: string[]) => boolean }

export function desdeBase(base: Base) {
  return (t: string) => {
    let filas = [...(base.tablas[t] ?? [])], uno = false
    const pedidos: string[] = []
    const filtro = (nombre: string, ok: (x: unknown, v: never) => boolean) => (c: string, v: unknown) => {
      pedidos.push(`${nombre} ${c}`); filas = filas.filter(f => ok(f[c], v as never)); return q
    }
    const q: Record<string, unknown> = {
      select: () => q, maybeSingle: () => { uno = true; return q },
      eq: filtro('eq', (x, v) => x === v), neq: filtro('neq', (x, v) => x !== v), in: filtro('in', (x, v: unknown[]) => v.includes(x)),
      gte: filtro('gte', (x, v: string) => String(x) >= v), gt: filtro('gt', (x, v: string) => String(x) > v),
      lte: filtro('lte', (x, v: string) => String(x) <= v), lt: filtro('lt', (x, v: string) => String(x) < v),
      like: filtro('like', (x, v: string) => {
        const partes = v.split('%'), txt = String(x ?? '')
        return partes.length === 1 ? txt === v : txt.startsWith(partes[0]) && txt.endsWith(partes.at(-1)!) && txt.includes(partes.join(''))
      }),
      order: (c: string, o?: { ascending?: boolean }) => { filas.sort((a, b) => (String(a[c]) < String(b[c]) ? -1 : 1) * (o?.ascending === false ? -1 : 1)); return q },
      limit: (n: number) => { filas = filas.slice(0, n); return q },
      then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => Promise.resolve(base.falla(t, pedidos)
        ? { data: null, count: null, error: { message: 'falló' } }
        : { data: uno ? filas[0] ?? null : filas, count: filas.length, error: null }).then(ok, ko),
    }
    return q
  }
}
