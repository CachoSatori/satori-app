// Solo para las pruebas del Inicio: una tarjeta que ya se leyó y no tiene nada que mostrar.
import { useEffect } from 'react'
import type { EstadoTarjeta } from './LugarInicio'

export function TarjetaSinNada({ onEstado }: { onEstado?: (e: EstadoTarjeta) => void }) {
  useEffect(() => { onEstado?.('nada') }, [onEstado])
  return null
}
