// Destinatarios del correo del cierre del conteo. Sin correos en el código (repo público): salen SOLO de los secretos que ya
// usan los reportes: REPORT_TO_EMAIL (principal) y VENTAS_DIA_CC_EMAIL (el contador; lo estrenó ventas-dia-contador, 16-dic).
// Misma regla que destinatario.ts de ventas-dia-contador. El remitente también es un secreto (CONTEO_FROM_EMAIL): el remitente
// propio solo puede estar escrito en las cuatro Edge que lista CLAUDE.md (excepción 2).
export function destinatarioDe(valor: string | null | undefined): string {
  const v = (valor ?? '').trim()
  return /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(v) ? v : ''
}

/** Lista separada por comas: solo las válidas, sin repetir y sin el principal. */
export function copiasDe(valor: string | null | undefined, principal: string): string[] {
  const vistos = new Set([principal.toLowerCase()])
  return (valor ?? '').split(',').map(destinatarioDe).filter(d => {
    const k = d.toLowerCase()
    if (!d || vistos.has(k)) return false
    vistos.add(k)
    return true
  })
}

/** «Nombre <correo>» o el correo solo. '' si no tiene forma de remitente. */
export function remitenteDe(valor: string | null | undefined): string {
  const v = (valor ?? '').trim()
  const m = /^([^<>\r\n]*)<([^<>]+)>$/.exec(v)
  return m ? (destinatarioDe(m[2]) ? v : '') : destinatarioDe(v)
}
