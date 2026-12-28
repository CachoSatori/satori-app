/**
 * Avisos de Apple (APNs): le dicen al iPhone que su pase cambió. El aviso va VACÍO (`{}`): el iPhone pide después la lista
 * de pases cambiados y el pase nuevo a nuestro servicio (`edgeApple.ts`). Módulo PURO: la red y la base se inyectan.
 *
 * Identificación: el certificado del Pass Type ID, el mismo que firma el pase (lo que pide la documentación de Apple). Está
 * detrás de `CanalAvisos`: para pasar a una clave .p8 alcanza con otro canal; la cola y el manejo de errores no cambian.
 * Los avisos de pases solo andan en el APNs de PRODUCCIÓN, también para los pases de staging: por eso el host es uno solo.
 *
 * Nada se pierde (mig 328): `club_apple_encolar` marca los registros y mueve el cursor `apple` en la misma transacción; la
 * marca se apaga recién cuando Apple aceptó el aviso. Un fallo la deja para la pasada siguiente.
 */
import type { IdentidadApple } from './appleIdentidad.ts'
import type { Rpc } from './sincronizar.ts'

export const HOST_APNS = 'https://api.push.apple.com'
const TOPE_MS_AVISO = 10_000
export const TOPE_MS_AVISAR = 90_000
const LOTE = 1000

export type ResultadoAviso =
  | { tipo: 'aceptado' }
  /** Apple dice que el token ya no vale (`desde`: cuándo lo supo, si lo dice). Se borra el aparato. */
  | { tipo: 'muerto'; desde: string | null }
  /** Falló este aviso; queda pendiente. */
  | { tipo: 'fallo'; detalle: string }
  /** El problema es nuestra credencial: fallarían todos. Se corta, sin borrar ni dar nada por avisado. */
  | { tipo: 'credencial'; detalle: string }
export interface CanalAvisos { enviar(pushToken: string): Promise<ResultadoAviso>; cerrar(): void }

type RespuestaApns = { status: number; json: () => Promise<unknown> }
export interface RedCertificado {
  fetch(url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }): Promise<RespuestaApns>
  cerrar(): void
}
/** Abre la red con certificado de cliente por HTTP/2 (en el Edge, `Deno.createHttpClient`). */
export type AbrirRed = (cert: string, clave: string) => RedCertificado

export async function leerRespuestaApns(r: RespuestaApns): Promise<ResultadoAviso> {
  if (r.status === 200) return { tipo: 'aceptado' }
  const j = await r.json().catch(() => null) as { reason?: unknown; timestamp?: unknown } | null
  const motivo = typeof j?.reason === 'string' && /^[A-Za-z]{1,40}$/.test(j.reason) ? j.reason : 'sin motivo'
  const detalle = `APNs ${r.status} ${motivo}`
  if (r.status === 410 || motivo === 'Unregistered' || motivo === 'ExpiredToken') {
    const ms = typeof j?.timestamp === 'number' && j.timestamp > 0 && j.timestamp < 1e14 ? j.timestamp : null
    return { tipo: 'muerto', desde: ms === null ? null : new Date(ms).toISOString() }
  }
  if (motivo === 'BadDeviceToken') return { tipo: 'muerto', desde: null }
  if (r.status === 403 || ['BadTopic', 'MissingTopic', 'TopicDisallowed', 'BadCertificateEnvironment'].includes(motivo)) return { tipo: 'credencial', detalle }
  return { tipo: 'fallo', detalle }
}

export function canalCertificado(id: IdentidadApple, abrir: AbrirRed): CanalAvisos {
  let red: RedCertificado | null = null
  return {
    async enviar(pushToken) {
      if (!/^[0-9a-f]{32,512}$/i.test(pushToken)) return { tipo: 'fallo', detalle: 'token con otra forma' }
      try { red ??= abrir(id.cert, id.clave) } catch { return { tipo: 'credencial', detalle: 'no se pudo usar el certificado' } }
      try {
        return await leerRespuestaApns(await red.fetch(`${HOST_APNS}/3/device/${pushToken}`, {
          method: 'POST', headers: { 'apns-topic': id.passTypeId, 'content-type': 'application/json' }, body: '{}',
          signal: AbortSignal.timeout(TOPE_MS_AVISO),
        }))
      } catch (e) {
        // Si Apple rechaza el certificado, `fetch` LANZA (alerta TLS); no hay respuesta. El mensaje no se copia: solo el tipo.
        // (Una conexión que se corta sin alerta no se distingue de un problema de red: queda como fallo, también pendiente.)
        let m = ''
        for (let x: unknown = e, i = 0; x instanceof Error && i < 5; x = x.cause, i++) m += ` ${x.message}`
        if (/alert|certificate|handshake|UnknownCA/i.test(m)) return { tipo: 'credencial', detalle: 'alerta TLS' }
        return { tipo: 'fallo', detalle: e instanceof Error && /^(Timeout|Abort)Error$/.test(e.name) ? 'sin respuesta a tiempo' : 'red' }
      }
    },
    cerrar() { try { red?.cerrar() } catch { /* ya cerrada */ } red = null },
  }
}

export interface ResultadoAvisar {
  /** Registros marcados en esta pasada. */ marcados: number
  /** Aparatos con aviso pendiente. */ pendientes: number
  avisados: number; muertos: number; fallidos: number
  credencial: boolean; cortado_por_tiempo: boolean
  /** Motivos distintos, sin tokens ni ids. */ errores: string[]
}
export async function avisarApple(d: { rpc: Rpc; passTypeId: string; canal: CanalAvisos; reloj?: () => number }): Promise<ResultadoAvisar> {
  const reloj = d.reloj ?? Date.now, inicio = reloj()
  const res: ResultadoAvisar = { marcados: 0, pendientes: 0, avisados: 0, muertos: 0, fallidos: 0, credencial: false, cortado_por_tiempo: false, errores: [] }
  const anotar = (e: string) => { if (!res.errores.includes(e)) res.errores.push(e) }
  const m = await d.rpc('club_apple_encolar', {})
  if (m.error) throw new Error('no se pudo encolar')
  res.marcados = Number(m.data ?? 0)
  const p = await d.rpc('club_apple_pendientes', { p_tipo: d.passTypeId, p_limite: LOTE })
  if (p.error) throw new Error('no se pudieron leer los pendientes')
  const filas = (p.data ?? []) as Array<{ aparato: string; push_token: string; cambio: number }>
  res.pendientes = filas.length
  try {
    for (const f of filas) {
      if (reloj() - inicio >= TOPE_MS_AVISAR) { res.cortado_por_tiempo = true; break }
      const r = await d.canal.enviar(f.push_token)
      if (r.tipo === 'credencial') { res.credencial = true; anotar(r.detalle); break }
      if (r.tipo === 'muerto') {
        const b = await d.rpc('club_apple_token_muerto', { p_push_token: f.push_token, p_desde: r.desde })
        if (!b.error && Number(b.data ?? 0) > 0) { res.muertos++; continue }
        if (b.error) anotar('base: token muerto')
      } else if (r.tipo === 'fallo') anotar(r.detalle)
      const ok = r.tipo === 'aceptado'
      const a = await d.rpc('club_apple_avisado', { p_tipo: d.passTypeId, p_aparato: f.aparato, p_cambio: f.cambio, p_ok: ok })
      if (a.error) anotar('base: avisado')   // queda pendiente: se repite el aviso, no se pierde
      if (ok) res.avisados++; else res.fallidos++
    }
  } finally { d.canal.cerrar() }
  return res
}
