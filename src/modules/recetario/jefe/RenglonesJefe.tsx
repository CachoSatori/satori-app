/** Recetario → «Pendientes» · lo que le toca a quien entra como jefe de un área: los mismos renglones que ve en la tablet. */
import { useEffect, useState } from 'react'
import { contarPuesto, type CuentaPuesto } from './fuentesSesion'
import type { PuestoJefe } from './puestosJefe'

const AREA = { cocina: 'Cocina', barra: 'Barra' } as const
const de = (p: PuestoJefe) => `${p.local}:${p.area}`

export default function RenglonesJefe({ puestos, usuario, onAbrir }: {
  puestos: readonly PuestoJefe[]; usuario: string; onAbrir: (p: PuestoJefe, preguntas: boolean) => void
}) {
  const [cuentas, setCuentas] = useState<Record<string, CuentaPuesto>>({})
  useEffect(() => {
    let vivo = true
    for (const p of puestos) void contarPuesto(p, usuario).then(c => { if (vivo) setCuentas(x => ({ ...x, [de(p)]: c })) })
    return () => { vivo = false }
  }, [puestos, usuario])
  if (puestos.length === 0) return null
  const varios = new Set(puestos.map(p => p.local)).size > 1
  return (
    <section aria-label="Lo tuyo como jefe" data-testid="renglones-jefe" style={{ marginBottom: '1rem' }}>
      <h2 className="sal-titulo">Lo tuyo como jefe</h2>
      <ul className="sal-lista">
        {puestos.map(p => {
          const c = cuentas[de(p)], donde = `${AREA[p.area]}${varios ? ` · ${p.nombreLocal}` : ''}`
          return [
            <Renglon key={`${de(p)}:r`} id={`jefe-revisar-${de(p)}`} titulo={`Recetas por revisar · ${donde}`} cuantos={c ? c.revisar : 'leyendo'} onAbrir={() => onAbrir(p, false)} />,
            // Sin preguntas no hay nada que abrir (como en la tablet); si no se pudieron contar, se dice.
            c && c.preguntas !== 0 && <Renglon key={`${de(p)}:p`} id={`jefe-preguntas-${de(p)}`} titulo={`Preguntas de gerencia · ${donde}`} cuantos={c.preguntas} onAbrir={() => onAbrir(p, true)} />,
          ]
        })}
      </ul>
    </section>
  )
}

function Renglon({ id, titulo, cuantos, onAbrir }: { id: string; titulo: string; cuantos: number | null | 'leyendo'; onAbrir: () => void }) {
  return (
    <li className="sal-grupo" data-testid={id}>
      <div className="sal-grupo-cab">
        <div>
          <div className="sal-que">{titulo}</div>
          <div className="sal-gris">{cuantos === 'leyendo' ? 'Contando…' : cuantos === null ? 'Sin comprobar: no se pudo leer cuántas quedan' : cuantos === 0 ? 'No queda ninguna' : cuantos === 1 ? 'Queda 1' : `Quedan ${cuantos}`}</div>
        </div>
        <button type="button" className="sal-btn" aria-label={`Abrir: ${titulo}`} onClick={onAbrir}>Abrir</button>
      </div>
    </li>
  )
}
