// Solo pruebas: sesiones ficticias, un navigator.locks EXCLUSIVO como el del navegador y un BroadcastChannel entre «pestañas»,
// para correr la app con el cliente REAL de supabase-js. Lo usan useAuth.candado.test.tsx y App.sesionReal.test.tsx.
export const CLAVE_SESION = 'sb-127-auth-token'
const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')

export const sesion = (id: string, vence = 3600, app_metadata: Record<string, unknown> = {}) => {
  const exp = Math.floor(Date.now() / 1000) + vence
  return { access_token: `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: id, exp })}.ZmlybWE`, refresh_token: `r-${id}`, token_type: 'bearer',
    expires_in: vence, expires_at: exp, user: { id, email: `${id}@ejemplo.test`, aud: 'authenticated', app_metadata, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' } }
}

/**
 * navigator.locks exclusivo: una cola por nombre; `signal` saca de la cola al que se cansó de esperar.
 * `demoraMs`: lo que tarda el navegador en dar el candado (en la app real va por otro proceso). Con demora, useAuth ya
 * escucha cuando el cliente termina de iniciar: es la carrera.
 */
export function candadoExclusivo(demoraMs = 0) {
  const colas = new Map<string, Promise<unknown>>()
  return {
    request(nombre: string, op: { signal?: AbortSignal }, fn: () => Promise<unknown>) {
      const previa = colas.get(nombre) ?? Promise.resolve()
      let entro = false, cansado = false
      const turno = previa.then(() => demoraMs ? new Promise(ok => setTimeout(ok, demoraMs)) : undefined)
        .then(() => { if (cansado) return; entro = true; return fn() })
      colas.set(nombre, turno.catch(() => undefined))
      return new Promise((ok, mal) => {
        turno.then(v => { if (!cansado) ok(v) }, mal)
        op.signal?.addEventListener('abort', () => {
          if (entro) return
          cansado = true
          mal(Object.assign(new Error('abortado'), { name: 'AbortError' }))
        })
      })
    },
  }
}

/** BroadcastChannel de mentira: cada `new` es otra pestaña; el mensaje llega a las demás, nunca a la que lo mandó. */
export function canalEntrePestanas() {
  const abiertos: { nombre: string; oyentes: ((e: { data: unknown }) => void)[] }[] = []
  return class {
    yo: (typeof abiertos)[number]
    constructor(nombre: string) { this.yo = { nombre, oyentes: [] }; abiertos.push(this.yo) }
    addEventListener(_: string, f: (e: { data: unknown }) => void) { this.yo.oyentes.push(f) }
    postMessage(data: unknown) {
      const copia = JSON.stringify(data)
      for (const o of abiertos) if (o !== this.yo && o.nombre === this.yo.nombre) setTimeout(() => o.oyentes.forEach(f => f({ data: JSON.parse(copia) })), 0)
    }
    close() { this.yo.oyentes = [] }
  }
}
