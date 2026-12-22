// El pedido a Resend, puro (probado en correo.test.ts e index.test.ts). Idempotency-Key = cierre + huella del cuerpo exacto:
//   · el mismo pedido repetido (reintento, respuesta perdida) lleva la MISMA clave y Resend no manda otro (guarda la clave 24 h);
//   · si se corrige el remitente o la copia del contador, cambia el cuerpo y cambia la clave. Con la misma clave y otro cuerpo,
//     Resend contesta 409 `invalid_idempotent_request` por 24 h (https://resend.com/docs/dashboard/emails/idempotency-keys).
// Dos toques a la vez no llegan acá: la base le da el correo a un solo intento.
export interface Config { apiKey: string; de: string; para: string; copias: string[] }
export interface CorreoListo { cierre: string; subject: string; html: string; soloContador: boolean }

export async function pedidoResend(c: Config, m: CorreoListo): Promise<{ url: string; init: { method: string; headers: Record<string, string>; body: string } }> {
  // ya le había llegado al negocio sin la copia: ahora va solo al contador
  const destino = m.soloContador ? { to: c.copias } : { to: [c.para], ...(c.copias.length ? { cc: c.copias } : {}) }
  const body = JSON.stringify({ from: c.de, ...destino, subject: m.subject, html: m.html })
  const huella = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body)))].map((b) => b.toString(16).padStart(2, '0')).join('')
  return { url: 'https://api.resend.com/emails', init: { method: 'POST', body,
    headers: { 'Authorization': `Bearer ${c.apiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': `conteo-cierre-${m.cierre}-${huella}` } } }
}
