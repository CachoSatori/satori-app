/** Por qué no se pudo leer y qué hacer, para la persona. Nunca el texto de la base. `null` = no contestó. */
export function queHacer(error: unknown): string {
  const m = error && typeof error === 'object' && 'message' in error ? String(error.message) : ''
  if (/JWT/i.test(m)) return 'Puede que la sesión se haya vencido. Tocá «Reintentar»; si sigue, salí y volvé a entrar.'
  // Una respuesta que no es JSON la puso algo del medio (el portal de una red, un servidor caído), no la base.
  if (error === null || /fetch|network|load failed|timeout|abort|unexpected token|not valid json|json (?:parse|input)/i.test(m)) return 'La base no contestó. Revisá internet y tocá «Reintentar».'
  return 'Tocá «Reintentar». Si sigue, avisá a la gerencia.'
}
