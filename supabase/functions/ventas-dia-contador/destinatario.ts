// Destinatario de los correos internos (owner). Firma del dueño (16-nov-2026): sin correo por defecto en el
// código (repo público). Sale SOLO del secreto REPORT_TO_EMAIL; si falta o no parece un correo, no se manda
// nada: la función loguea «falta destinatario» y devuelve un error claro.

/** Normaliza el valor del secreto: '' si falta o no tiene forma de correo. */
export function destinatarioDe(valor: string | null | undefined): string {
  const v = (valor ?? '').trim()
  return /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(v) ? v : ''
}

export const FALTA_DESTINATARIO = 'falta destinatario'

// Copia al correo oficial del contador (pedido del dueño, 16-dic-2026). Secreto OPCIONAL y propio de esta
// función: no toca REPORT_TO_EMAIL (el de los otros reportes). Lista separada por comas; cada dirección pasa
// por la MISMA regla que destinatarioDe. Las inválidas se descartan, las repetidas (y la igual al destino
// principal, sin distinguir mayúsculas) no se duplican. Sin copias válidas, el correo sale igual al principal.
export const SECRETO_COPIAS = 'VENTAS_DIA_CC_EMAIL'

export interface Copias {
  /** Direcciones válidas, sin repetir y sin el destino principal (van en `cc`). */
  copias: string[]
  /** Elementos de la lista que no tienen forma de correo (se descartan). */
  invalidas: number
  /** Elementos repetidos o iguales al destino principal (se descartan). */
  repetidas: number
}

export function copiasDe(valor: string | null | undefined, principal: string): Copias {
  const vistos = new Set<string>()
  if (principal) vistos.add(principal.toLowerCase())
  const r: Copias = { copias: [], invalidas: 0, repetidas: 0 }
  for (const parte of (valor ?? '').split(',')) {
    if (!parte.trim()) continue
    const d = destinatarioDe(parte)
    if (!d) { r.invalidas++; continue }
    const k = d.toLowerCase()
    if (vistos.has(k)) { r.repetidas++; continue }
    vistos.add(k)
    r.copias.push(d)
  }
  return r
}

/** Línea de log de las copias, SIN direcciones: solo el nombre del secreto y conteos. */
export function logCopias(valor: string | null | undefined, c: Copias): Record<string, unknown> | null {
  const configurado = !!(valor ?? '').trim()
  if (!configurado) return { etapa: 'copias', secreto: SECRETO_COPIAS, estado: 'sin_configurar', copias: 0 }
  if (c.copias.length === 0) {
    return { etapa: 'copias', secreto: SECRETO_COPIAS, estado: 'sin_copias_validas', copias: 0, invalidas: c.invalidas, repetidas: c.repetidas }
  }
  if (c.invalidas > 0) {
    return { etapa: 'copias', secreto: SECRETO_COPIAS, estado: 'parcial', copias: c.copias.length, invalidas: c.invalidas, repetidas: c.repetidas }
  }
  return null
}

/** Cuerpo para Resend: destino principal en `to`; las copias en `cc` solo si hay (sin `cc` vacío). */
export function cuerpoResend(
  from: string, to: string, copias: string[],
  c: { subject: string; html: string; attachments: { filename: string; content: string }[] },
): Record<string, unknown> {
  return {
    from, to: [to],
    ...(copias.length > 0 ? { cc: [...copias] } : {}),
    subject: c.subject, html: c.html,
    attachments: c.attachments.map(a => ({ filename: a.filename, content: a.content })),
  }
}
