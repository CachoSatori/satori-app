/** De qué se trata un error, para elegir las palabras. `null` = no contestó. */
export function causaDe(error: unknown): 'sesion' | 'sinRespuesta' | 'otra' {
  const m = error && typeof error === 'object' && 'message' in error ? String(error.message) : ''
  if (/JWT/i.test(m)) return 'sesion'
  // Una respuesta que no es JSON la puso algo del medio (el portal de una red, un servidor caído), no la base.
  if (error === null || /fetch|network|load failed|timeout|abort|unexpected token|not valid json|json (?:parse|input)/i.test(m)) return 'sinRespuesta'
  return 'otra'
}

const AL_LEER = {
  sesion:       'Puede que la sesión se haya vencido. Tocá «Reintentar»; si sigue, salí y volvé a entrar.',
  sinRespuesta: 'La base no contestó. Revisá internet y tocá «Reintentar».',
  otra:         'Tocá «Reintentar». Si sigue, avisá a la gerencia.',
}

/** Por qué no se pudo leer y qué hacer, para la persona. Nunca el texto de la base. */
export const queHacer = (error: unknown): string => AL_LEER[causaDe(error)]
