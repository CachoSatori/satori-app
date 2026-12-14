// «Satori Conteo»: SOLO el conteo del aparato (habilitar con código, área, lugares, contar, enviar y cola sin señal).
// Reusa ConteoAparato/ConteoFlujo tal cual: ninguna lógica del conteo vive acá.
import { useEffect } from 'react'
import ConteoAparato from '../modules/inventario/conteo/ConteoAparato'
import { volverAContar } from './rutaConteo'

export default function ConteoApp({ base = import.meta.env.BASE_URL }: { base?: string }) {
  useEffect(() => {
    const ir = () => { volverAContar(base, window.location, window.history) }
    ir()
    window.addEventListener('popstate', ir)
    return () => window.removeEventListener('popstate', ir)
  }, [base])
  return <ConteoAparato propia />
}
