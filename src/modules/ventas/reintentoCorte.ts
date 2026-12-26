// Cuando la base corta una lectura por tiempo (8 s, código 57014) casi siempre es porque en ese momento atendía muchos pedidos: se
// vuelve a pedir UNA vez. Al segundo corte, o con cualquier otro error, la falla sigue su camino: aviso y «Reintentar».

/** Un error de la base con su código (el mensaje es el de siempre). */
export class ErrorDeBase extends Error {
  readonly code: string | undefined
  constructor(e: { code?: string; message: string }) {
    super(e.message)
    this.code = e.code
  }
}

const cortoPorTiempo = (e: unknown): boolean => e instanceof ErrorDeBase && e.code === '57014'

export async function conUnReintento<T>(leer: () => Promise<T>): Promise<T> {
  try {
    return await leer()
  } catch (e) {
    if (!cortoPorTiempo(e)) throw e
    return leer()
  }
}
