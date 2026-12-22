// El flujo de `conteo-cierre-email`, sin red (index.ts le pasa los clientes). Probado en proceso.test.ts.
//   1. ¿Quien llama puede? Lo decide la base (inv_cierre_correo_permiso): la credencial del aparato o la sesión de gerencia.
//   2. La base le da el correo a UN solo intento (inv_cierre_correo_tomar). Ya enviado, en curso o reemplazado: no se manda.
//      Si ya salió sin la copia del contador y hoy está configurada, la base lo da una vez más, solo para el contador.
//   3. Se manda con Idempotency-Key (resend.ts): si se mandó y no se llegó a anotar, el reintento no duplica.
//   4. Se anota el resultado. Si falla, el cierre no cambia: queda «no salió» y se puede reenviar.
// La respuesta no trae nombres, correos ni números: solo si salió y si iba con la copia del contador.
import { asunto, html, type Cierre } from './correo.ts'

export interface Deps {
  permiso: (cierre: string, credencial: string | null) => Promise<boolean>
  tomar: (cierre: string) => Promise<{ tomar: boolean; motivo?: string; contador?: boolean | null; intento?: number; solo_contador?: boolean; cierre?: Cierre }>
  resultado: (cierre: string, intento: number, ok: boolean, error: string | null, contador: boolean) => Promise<void>
  /** Qué falta configurar («remitente», «destinatario», «resend») o null. */
  falta: string | null
  /** ¿Va con la copia del contador? */
  contador: boolean
  enviar: (c: { cierre: string; subject: string; html: string; soloContador: boolean }) => Promise<{ ok: boolean; status: number }>
  log: (o: Record<string, unknown>) => void
}
export interface Salida { status: number; body: Record<string, unknown> }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function procesar(cuerpo: unknown, d: Deps): Promise<Salida> {
  const b = (cuerpo && typeof cuerpo === 'object' ? cuerpo : {}) as { cierre_id?: unknown; credencial?: unknown }
  if (typeof b.cierre_id !== 'string' || !UUID.test(b.cierre_id)) return { status: 400, body: { ok: false, code: 'cierre_id' } }
  const id = b.cierre_id.toLowerCase()
  const credencial = typeof b.credencial === 'string' && b.credencial ? b.credencial : null
  if (!await d.permiso(id, credencial)) return { status: 403, body: { ok: false, code: 'no_autorizado' } }

  const t = await d.tomar(id)
  if (!t.tomar || !t.cierre || !t.intento) {
    return { status: 200, body: { ok: t.motivo === 'enviado', code: t.motivo ?? 'desconocido', contador: t.contador ?? null } }
  }
  let error: string | null = d.falta ? `falta_${d.falta}` : null
  if (!error) {
    try {
      const r = await d.enviar({ cierre: id, subject: asunto(t.cierre), html: html(t.cierre), soloContador: t.solo_contador === true })
      if (!r.ok) error = `resend_${r.status}`
    } catch { error = 'sin_respuesta' }
  }
  if (error) d.log({ etapa: 'correo', error, intento: t.intento })
  try {
    await d.resultado(id, t.intento, !error, error, d.contador)
  } catch {
    d.log({ etapa: 'anotar', intento: t.intento })   // si salió, la clave evita que un reintento lo duplique
  }
  return { status: 200, body: error ? { ok: false, code: error } : { ok: true, code: 'enviado', contador: d.contador } }
}
