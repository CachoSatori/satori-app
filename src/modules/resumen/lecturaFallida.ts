/** «Semana» y «Reporte Mensual»: qué parte no se pudo leer, para decirlo en vez de mostrar cero. */
export class LecturaFallida extends Error {
  readonly que: string
  constructor(que: string, causa: unknown) {
    super(`${que}: ${causa instanceof Error ? causa.message : String(causa)}`)
    this.que = que
  }
}

/** La misma lectura; si falla, el error dice qué era. `que` va con artículo y en plural: «las ventas». */
export async function leyendo<T>(que: string, lectura: Promise<T>): Promise<T> {
  try { return await lectura } catch (e) { throw new LecturaFallida(que, e) }
}

export const queNoSeLeyo = (e: unknown): string => (e instanceof LecturaFallida ? e.que : 'los datos')
