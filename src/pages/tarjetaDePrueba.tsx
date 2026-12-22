// Solo para las pruebas del Inicio: una tarjeta que ya se leyó y no tiene nada que mostrar.
import { useEffect } from 'react'
import type { AvisarTarjeta } from './FilaInicio'

export function TarjetaSinNada({ onEstado }: { onEstado?: AvisarTarjeta }) {
  useEffect(() => { onEstado?.('nada') }, [onEstado])
  return null
}
