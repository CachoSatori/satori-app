// Qué secciones abrió la persona en una pantalla (rediseño de usabilidad, dic-2026). Vive arriba del contenido: al cambiar
// de período siguen como estaban.
import { useState } from 'react'

export interface Bloques<B extends string> { abierta: (b: B) => boolean; alternar: (b: B) => void }

export function useBloques<B extends string>(deEntrada: readonly B[] = []): Bloques<B> {
  const [tocadas, setTocadas] = useState<Partial<Record<B, boolean>>>({})
  const abierta = (b: B) => tocadas[b] ?? deEntrada.includes(b)
  return { abierta, alternar: b => setTocadas(t => ({ ...t, [b]: !(t[b] ?? deEntrada.includes(b)) })) }
}
