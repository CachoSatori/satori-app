// Una lectura de Ventas que falló, dicha igual en todas las pantallas: qué no se pudo leer, qué hacer y «Reintentar».
import { ErrorLectura } from '../../shared/ui/estandar'
import { queHacer } from './queHacer'

export default function FalloLectura({ titulo = 'No se pudo leer el PoS.', error, onReintentar }: {
  titulo?: string; error: unknown; onReintentar: () => void
}) {
  return <ErrorLectura titulo={titulo} onReintentar={onReintentar}>{queHacer(error)}</ErrorLectura>
}
