/**
 * Mig 284 · el aviso de descuentos del PoS, aislado: se carga aparte y, si falla (red, base, módulo), no muestra nada.
 * Caja Diaria y el cierre nunca dependen de él (decisión del dueño 18-dic: el aviso no frena nada).
 */
import { Component, lazy, Suspense, type ReactNode } from 'react'

const AvisoDescuentos = lazy(() => import('./AvisoDescuentos'))

class Aislado extends Component<{ children: ReactNode }, { roto: boolean }> {
  state = { roto: false }
  static getDerivedStateFromError() { return { roto: true } }
  componentDidCatch() { /* el aviso es opcional: Caja sigue igual */ }
  render() { return this.state.roto ? null : this.props.children }
}

export default function AvisoDescuentosSeguro({ local }: { local: string }) {
  return <Aislado><Suspense fallback={null}><AvisoDescuentos local={local} /></Suspense></Aislado>
}
